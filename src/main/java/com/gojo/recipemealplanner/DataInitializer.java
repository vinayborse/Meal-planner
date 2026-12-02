package com.gojo.recipemealplanner;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gojo.recipemealplanner.model.Recipe;
import com.gojo.recipemealplanner.repository.RecipeRepository;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.ClassPathResource;

import java.io.InputStream;
import java.util.List;

@Configuration
public class DataInitializer {

    @Bean
    CommandLineRunner initDatabase(RecipeRepository recipeRepository, ObjectMapper objectMapper) {
        return args -> {
            List<Recipe> existingStarters = recipeRepository.findByUserIdIsNull();
            if (existingStarters.size() < 200) {
                try {
                    ClassPathResource resource = new ClassPathResource("recipes.json");
                    try (InputStream is = resource.getInputStream()) {
                        List<Recipe> recipes = objectMapper.readValue(is, new TypeReference<List<Recipe>>() {});
                        if (!existingStarters.isEmpty()) {
                            recipeRepository.deleteAll(existingStarters);
                        }
                        recipes.forEach(recipe -> recipe.setUser(null));
                        recipeRepository.saveAll(recipes);
                        System.out.println("Recipes updated with 200+ items in English & Hindi! Count: " + recipes.size());
                    }
                } catch (Exception e) {
                    System.err.println("Could not load recipes from recipes.json: " + e.getMessage());
                    e.printStackTrace();
                }
            }
        };
    }
}
